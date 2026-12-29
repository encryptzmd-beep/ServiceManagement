import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { DAY_TYPES } from '../finance-reports-component/daybook-rules';
import { NEW_KEYS, mayMake, newPath, typeTakes } from '../finance-reports-component/ledger-report-rules';
import { goodsPage, movePage } from '../finance-reports-component/stock-summary-rules';
import { financeBackTo, financeBackUrl, financeNewDate } from './finance-back';

/** From a report to a document and back (deep test, issues 12, 13, 14, 15, 20). */
describe('finance reports and their documents', () => {
  it('goes back to the report with the document it was on; only a Finance address is taken', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const router = TestBed.inject(Router);
    const back = financeBackTo('/finance/reports/daybook?p=today', 'Daybook')!;
    expect(router.serializeUrl(financeBackUrl(router, back, 41))).toBe('/finance/reports/daybook?p=today&row=41');
    expect(router.serializeUrl(financeBackUrl(router, back, 0))).toBe('/finance/reports/daybook?p=today');
    expect(financeBackTo('https://elsewhere.example/finance/', 'x')).toBeNull();
    expect(financeNewDate('2026-12-29')).toBe('2026-12-29');
    expect(financeNewDate('today')).toBeNull();
  });

  it('F8 makes a Sales Invoice and F9 a Purchase, for a party and with the right only', () => {
    expect(NEW_KEYS.filter(k => k.type < 3).map(k => [k.key, k.type])).toEqual([['F8', 1], ['F9', 2]]);
    expect([newPath(1), newPath(2)]).toEqual(['/finance/vouchers/sales-invoice', '/finance/vouchers/purchase']);
    expect([typeTakes(1, 1), typeTakes(2, 1), typeTakes(1, 2), typeTakes(2, 0)]).toEqual([true, true, false, false]);
    expect(mayMake({ salesInvoice: { create: true } } as any, 1)).toBe(true);
    expect(mayMake({ salesInvoice: { create: false } } as any, 1)).toBe(false);
    expect(mayMake(null, 1)).toBe(false);
  });

  it('every voucher opens on its own page, and the Daybook has every type', () => {
    expect(movePage(10)?.path).toBe('/finance/vouchers/purchase-order');
    expect(goodsPage({ voucherTypeId: 7, withItems: false })).toBeNull();
    expect(goodsPage({ voucherTypeId: 7, withItems: true })?.path).toBe('/finance/vouchers/sales-return');
    expect(DAY_TYPES.length).toBe(16);
  });
});
